# TriageIQ — Multi-Company Support Agent

TriageIQ classifies, routes, and manages customer support tickets across **HackerRank**, **Claude (Anthropic)**, and **Visa**.

Stage 3 adds the core support system behind the original browser console: a Node.js server, a SQLite database, secure sign-in, role-based access, company workspaces, a ticket lifecycle, and an authenticated dashboard.

The project has **zero runtime dependencies** and needs only Node.js 22.13+ (Node.js 24 is recommended).

---

## What Is Included

- **Classic triage console** at `/`: the original deterministic browser engine (`triage-engine.js`), sample tickets, and CSV export. It still works with no account.
- **Sign-in page** at `/login`: sign in, register as a customer, or create the first Super Admin account.
- **Dashboard** at `/dashboard`: Overview, Tickets, Companies, Team, and Activity (with an Audit tab). Light and dark themes. Responsive layout.
- **REST API** under `/api/`: auth, companies, tickets, ticket messages, users, analytics, activity, and audit logs.
- **Database**: SQLite schema with migrations, seed data for the three companies, and tenant-scoped queries.
- **Security**: scrypt password hashing, hashed session tokens in an `HttpOnly` cookie, server-enforced RBAC, cross-company isolation, rate limits, audit logs with redaction, and strict security headers.
- **Server-side ticket classification**: category, request type, risk level, risk score, and priority suggestion. No external AI provider is called.
- **Tests**: 35 tests across 8 files using Node's built-in test runner.

---

## Quick Start

Requirements: Node.js 22.13 or newer.

```bash
git clone https://github.com/panditbhavik15/multi-company-support-agent.git
cd multi-company-support-agent
git checkout feat/stage-3-core-support-system    # once the pull request is merged, use main

cp .env.example .env
# Set AUTH_SECRET in .env to a long random string.

npm run db:migrate
npm run db:seed
npm start
```

Open:

- `http://127.0.0.1:3000/` — classic triage console
- `http://127.0.0.1:3000/login` — sign in, register, or create the first Super Admin
- `http://127.0.0.1:3000/dashboard` — workspace (needs a session)

There is no `npm install` step. The server loads `.env` automatically when the file exists.

### First Account

When the database has no users, `/login` shows **Create the Super Admin account**. The first registration becomes a platform Super Admin with access to every company.

After that:

- Public registration creates a `customer` in a chosen active company. It never creates an admin.
- A Super Admin onboards a company from **Companies → New company** and can add the first Company Admin at the same time.
- Company Admins add staff and customers in **Team**.

The seed adds the HackerRank, Claude, and Visa companies. It adds no users and no secrets.

---

## Roles

| Role | Works in | Can do |
| --- | --- | --- |
| `super_admin` | All companies | Everything, plus create companies and move users between companies |
| `company_admin` | One company | Manage tickets, team, company settings, analytics, activity, audit |
| `support_agent` | One company | Handle and assign tickets, reply, add internal notes, read analytics and activity |
| `customer` | One company | Create tickets, view own tickets, reply. No internal notes, no triage data |

All permission checks run on the server. A user cannot read or change data of another company, even with a known ID. Cross-company IDs return `404`.

---

## Ticket Lifecycle

- Statuses: `open`, `in_progress`, `pending`, `resolved`, `closed`.
- Priorities and risk levels: `low`, `medium`, `high`, `critical`.
- Staff can search, filter, sort, paginate, assign, update, comment, add internal notes, and delete tickets.
- Each ticket stores its triage result, a message thread, and an activity timeline.
- Optional company setting `autoAssign` assigns new tickets to the first active staff member.
- Every ticket create, update, and delete writes an audit log row.
- Search, filters, and analytics use only real database rows. No placeholder metrics.

---

## Project Structure

```text
multi-company-support-agent/
├── index.html, index.css, app.js, triage-engine.js   # Classic console at /
├── login.html, login.js                              # Sign in / register at /login
├── dashboard.html, dashboard.css, dashboard.js       # Workspace at /dashboard
├── src/
│   ├── config.js                                     # Env loading and validation
│   ├── domain/constants.js                           # Roles, permissions, statuses, defaults
│   ├── ai/triage-classifier.js                       # Deterministic ticket classifier
│   ├── security/                                     # passwords, RBAC, rate limiter
│   ├── observability/logger.js                       # JSON logs with redaction
│   ├── db/                                           # SQLite client, migrations, seed, repositories
│   └── server/                                       # HTTP server, auth, validation, handlers
├── scripts/                                          # check-syntax, check-assets, run-tests
├── tests/                                            # node:test suites and helpers
├── docs/                                             # Architecture, schema, API, setup, decisions
├── .github/workflows/node.js.yml                     # CI on Node 22.x and 24.x
├── .env.example                                      # Environment variable template
├── package.json                                      # Scripts and engine range
└── LICENSE                                           # MIT License
```

---

## Checks and Tests

```bash
npm run check:syntax    # syntax-check every .js and .mjs file
npm run check:assets    # verify local asset references in the three HTML pages
npm test                # run all tests
```

Run one test file:

```bash
node --test tests/tickets-isolation.test.mjs
```

Stage 3 local result (Node 24, 2026-12-27): syntax 46 files pass, assets 7 references in 3 pages pass, tests 35/35 pass.

CI runs the same checks for Node.js 22.x and 24.x, plus migrations and a double seed to prove idempotency.

---

## Documentation

| File | Content |
| --- | --- |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Baseline and target architecture, plus the Stage 3 implementation |
| [`docs/DATABASE_SCHEMA.md`](docs/DATABASE_SCHEMA.md) | Tables, columns, indexes, triggers, isolation rules |
| [`docs/API_SPECIFICATION.md`](docs/API_SPECIFICATION.md) | Endpoints, request and response shapes, error codes, permission matrix |
| [`docs/DEVELOPMENT_SETUP.md`](docs/DEVELOPMENT_SETUP.md) | Setup, environment variables, tests, troubleshooting |
| [`docs/TECH_STACK_DECISIONS.md`](docs/TECH_STACK_DECISIONS.md) | Locked technical choices and rejected options |
| [`docs/ROADMAP.md`](docs/ROADMAP.md) | Stage plan |
| [`docs/PROJECT_BRIEF.md`](docs/PROJECT_BRIEF.md), [`docs/PRD.md`](docs/PRD.md) | Product overview and requirements |
| [`docs/RISK_REGISTER.md`](docs/RISK_REGISTER.md), [`docs/ACCEPTANCE_CRITERIA.md`](docs/ACCEPTANCE_CRITERIA.md) | Risks and stage gates |

---

## Classic Triage Engine

`window.triageTicket({ issue, subject, company, context })` in [`triage-engine.js`](triage-engine.js) runs in the browser at `/`:

1. Validate input and flag prompt injection.
2. Detect the company from the selected value or keywords.
3. Classify product area and request type.
4. Decide auto-reply or escalation from risk rules and context.
5. Build the response and internal justification.

The original engine and its 10 tests are unchanged.

---

## Current Limitations

- No password reset, email verification, or multi-factor sign-in.
- No external AI provider. Classification is deterministic and local.
- No email notifications or outbound webhooks.
- Logo is a URL field only. No file upload.
- SQLite serves one server process. Rate limits are in memory per process.
- Users are created with a password by an admin. There are no email invites.
- Audit logs have no export or retention rotation yet.

These items belong to later roadmap stages. See [`docs/ROADMAP.md`](docs/ROADMAP.md).

---

## License

Licensed under the [MIT License](LICENSE).
