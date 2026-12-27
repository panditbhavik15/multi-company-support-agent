# TriageIQ — Development Setup

**Scope:** Run, test, and maintain the Stage 3 core support system locally.

---

## 1. Requirements

- Node.js **22.13 or newer**. Node.js **24 LTS** is recommended and pinned in `.nvmrc`.
- Git.
- No npm install step. The project has zero dependencies.

Check your version:

```bash
node --version
```

If `node --version` is lower than `v22.13.0`, install a newer release. On Windows, use the official installer or a version manager. With `nvm`, run `nvm use` in the repository root.

---

## 2. First-Time Setup

```bash
git clone https://github.com/panditbhavik15/multi-company-support-agent.git
cd multi-company-support-agent
git checkout feat/stage-3-core-support-system    # once the Stage 3 pull request is merged, use main
```

Copy the example environment file:

```bash
cp .env.example .env
```

Edit `.env` and set at least:

```dotenv
AUTH_SECRET=replace-with-a-long-random-string-at-least-32-chars
```

For local use, any long random string works. In production, `AUTH_SECRET` must be at least 32 characters or the server refuses to start.

Create and seed the database:

```bash
npm run db:migrate
npm run db:seed
```

Start the server:

```bash
npm start
```

Open `http://127.0.0.1:3000/` for the classic console, or `http://127.0.0.1:3000/login` to create the first account and open the dashboard.

For auto-restart during development, use `npm run dev` (Node's `--watch`).

---

## 3. Environment Variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port. `0` lets the OS pick a free port. |
| `HOST` | `127.0.0.1` | Bind address. Use `0.0.0.0` only inside a container or trusted network. |
| `NODE_ENV` | `development` | `production` turns on the `AUTH_SECRET` length check and defaults `COOKIE_SECURE` to `true`. |
| `DATABASE_PATH` | `./data/triageiq.db` | SQLite file. Relative paths resolve from the repository root. `:memory:` is valid for one-off runs. |
| `AUTH_SECRET` | empty | Key for hashing client IPs in audit logs, and the production startup check. Use a long random value. |
| `SESSION_TTL_HOURS` | `168` | Session lifetime (7 days). Positive number. |
| `COOKIE_SECURE` | `true` in production, else `false` | Adds the `Secure` cookie flag. Set `true` behind HTTPS. |
| `AUTH_RATE_LIMIT_MAX` | `20` | Login and register attempts per IP per window. |
| `AUTH_RATE_LIMIT_WINDOW_MS` | `600000` | Auth rate-limit window in milliseconds (10 minutes). |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error`, or `silent`. |
| `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY` | not set | Reserved for later AI stages. Not used in Stage 3. |

The server loads `.env` from the repository root when the file exists. Real environment variables take precedence over `.env` values. Do not commit `.env`.

---

## 4. Database Commands

```bash
npm run db:migrate    # apply pending SQL migrations
npm run db:seed       # insert HackerRank, Claude, Visa if missing (safe to repeat)
```

Both commands print one JSON line with the database path and what changed.

Reset a local database:

1. Stop the server.
2. Delete `data/triageiq.db`, `data/triageiq.db-wal`, and `data/triageiq.db-shm`.
3. Run `npm run db:migrate` and `npm run db:seed`.

The default `data/` folder is gitignored. Test runs use temporary databases in the system temp folder and never touch `data/`.

---

## 5. Using the App

### First account

1. Open `http://127.0.0.1:3000/login`.
2. The form shows **Create the Super Admin account** when no user exists. Fill in name, email, and password (8+ characters, one letter, one number).
3. After submit, the browser opens `/dashboard`.

The first account is a platform Super Admin with access to every company. Public registration after this point creates a `customer` in a chosen active company, never an admin.

### Onboard a company

1. Sign in as Super Admin.
2. Open **Companies**, then **New company**.
3. Enter the company name (slug is generated), optional support email and logo URL, and optional **first Company Admin** name, email, and password.
4. The company and its admin are created in one transaction. The new admin can sign in and work only inside that company.

### Team and tickets

- **Team**: Company Admin adds staff (`support_agent`) and customers in their company. Super Admin sees and manages all users and can move a user between companies.
- **Tickets**: Staff create tickets from **New ticket**. The server classifies each ticket (category, request type, risk, priority suggestion). Tickets can be filtered, searched, sorted, assigned, updated, replied to, and deleted. Staff can add internal notes. Customers see only their own tickets and never see internal notes or triage data.
- **Activity**: ticket timeline events across the scope. **Audit** tab: security and change log, visible to Super Admin and Company Admin.
- **Overview**: real counts from the database. There are no sample or fake numbers. An empty database shows zeros.

### Theme

The sun/moon button switches light and dark mode. The first visit follows the operating system setting.

---

## 6. Checks and Tests

```bash
npm run check:syntax    # node --check on every .js and .mjs file
npm run check:assets    # verify local asset paths in index.html, login.html, dashboard.html
npm test                # run all tests under tests/ with node --test
```

Run one test file:

```bash
node --test tests/tickets-isolation.test.mjs
```

Stage 3 baseline result (local, Node 24, 2026-12-27):

| Check | Result |
| --- | --- |
| `npm run check:syntax` | pass, 46 files |
| `npm run check:assets` | pass, 7 references in 3 pages |
| `npm test` | pass, 35 tests in 8 files, 0 failed |

Test files:

| File | Covers |
| --- | --- |
| `tests/triage-engine.test.mjs` | Classic browser engine (10 tests, unchanged contract) |
| `tests/triage-classifier.test.mjs` | Server classifier categories, risk, word-boundary cases |
| `tests/db-migrations.test.mjs` | Schema creation, idempotent migrate and seed, ticket number trigger |
| `tests/auth-companies.test.mjs` | Bootstrap, registration rules, company onboarding, team hierarchy |
| `tests/tickets-isolation.test.mjs` | Ticket lifecycle, assignment, messages, internal notes, cross-company isolation, search and filters, analytics |
| `tests/account-lifecycle.test.mjs` | Role and company changes for users, company field clearing |
| `tests/api-validation.test.mjs` | Auth guards, field validation, safe errors, headers, cookie flags, audit redaction, RBAC matrix, rate limits |
| `tests/pages.test.mjs` | Page serving, content types, `/dashboard` and `/login` redirects |

Tests set `AUTH_RATE_LIMIT_MAX=1000` so the rate-limit test is not affected by other tests. Each test starts its own server on a random local port with a temporary database.

---

## 7. CI

`.github/workflows/node.js.yml` runs on pull requests to `main` and pushes to `main`, for Node.js 22.x and 24.x:

1. `npm run check:syntax`
2. `npm run check:assets`
3. `npm run db:migrate`, then `npm run db:seed` twice
4. `npm test`

CI sets `DATABASE_PATH=./data/ci.db`, a test `AUTH_SECRET`, and `LOG_LEVEL=silent`.

---

## 8. Project Layout

```text
multi-company-support-agent/
├── index.html, index.css, app.js, triage-engine.js   # Classic console at /
├── login.html, login.js                              # Sign in / register at /login
├── dashboard.html, dashboard.css, dashboard.js       # Workspace at /dashboard
├── src/
│   ├── config.js                                     # Environment loading and checks
│   ├── domain/constants.js                           # Roles, permissions, statuses, defaults
│   ├── ai/triage-classifier.js                       # Deterministic server classifier
│   ├── security/                                     # passwords.js, rbac.js, rate-limit.js
│   ├── observability/logger.js                       # JSON logger with redaction
│   ├── db/
│   │   ├── client.js, sql.js, migrate.js, seed.js
│   │   ├── migrations/001_initial_schema.sql
│   │   └── repositories/                             # companies, users, sessions, tickets,
│   │                                                 # messages, activity, audit, analytics
│   └── server/
│       ├── index.js                                  # Startup, listen, graceful shutdown
│       ├── app.js                                    # Route table and error handling
│       ├── http.js, validation.js, auth.js
│       └── handlers/                                 # auth, companies, tickets, users, analytics, pages
├── scripts/                                          # check-syntax, check-assets, run-tests
├── tests/                                            # node:test suites and helpers
├── docs/                                             # Project and Stage 3 documentation
└── .github/workflows/node.js.yml                     # CI
```

---

## 9. Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `Cannot find module ... node:sqlite` | Node is older than 22.5. Use Node 22.13+ or 24. |
| `AUTH_SECRET must be at least 32 characters in production` | Set `NODE_ENV=production` only in a real production setup, and set a long random `AUTH_SECRET`. |
| `EADDRINUSE` on start | Another server uses the port. Set another `PORT` or stop the other process. |
| `PORT must be an integer between 0 and 65535` | Fix `PORT` in `.env` or the environment. |
| `SQLite is an experimental feature` warning | Expected on Node 22/24. It is not an error. |
| Login page keeps coming back to login | The cookie is missing or expired. Check that the browser accepts cookies on `127.0.0.1`, then sign in again. |
| `429 Too many attempts` while testing login | Wait for the rate-limit window, restart the server, or raise `AUTH_RATE_LIMIT_MAX` in `.env` for local work. |
| Dashboard shows empty lists | Check the scope selector (Super Admin) and that migrations and seed ran. Empty lists are correct for an empty database. |
| Registration says "Please select a valid company" | A user already exists, so registration needs an active company. Seed the database or create a company as Super Admin. |

---

## 10. Code Conventions

- Keep zero runtime dependencies.
- Add a new migration file instead of editing an applied `.sql` file.
- Scope every tenant query through `tenantClause(scope, column)`. Never trust a `companyId` from the request for non-super users.
- Check permissions in the handler with `requirePermission` before data access.
- Return `HttpError(status, CODE, safeMessage, { details })` for user-facing failures. Do not leak internals.
- Build DOM with `textContent` and node creation. Do not add dynamic `innerHTML`.
- Add tests for new permission rules, validation, and isolation behavior.
