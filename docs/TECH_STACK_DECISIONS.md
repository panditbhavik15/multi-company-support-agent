# TriageIQ — Tech Stack Decisions

**Status:** Locked for Stage 3 (2026-12-27)
**Scope:** Core support system in `multi-company-support-agent`

This file records the technical choices that the Stage 3 build follows. Later stages must keep these choices unless a new decision replaces them here.

---

## 1. Runtime and Language

| Decision | Choice |
| --- | --- |
| Runtime | Node.js 24 (local). Node.js 22.13 or newer is supported. |
| Language | JavaScript ES modules (`"type": "module"`). No TypeScript build step. |
| CI matrix | Node.js 22.x and 24.x on Ubuntu. |
| Local version file | `.nvmrc` pins Node 24. |
| Engine range | `package.json` sets `engines.node` to `>=22.13`. |

**Why:** `node:sqlite` is built in from Node 22.5, and `process.loadEnvFile` is built in from Node 20.12. Both need no extra packages. Node 22.13 is the first 22.x release with a stable `node:sqlite` API surface for this use.

**Trade-off:** `node:sqlite` still prints an `ExperimentalWarning`. The server logs this warning on startup. It does not affect behavior.

---

## 2. Dependencies

**Decision:** Zero runtime and zero development dependencies.

**Why:** The project uses only Node built-ins: `node:http`, `node:crypto`, `node:fs`, `node:path`, `node:sqlite`, `node:test`, `node:url`, `node:events`, `node:os`. This keeps install time at zero, removes supply-chain risk, and keeps CI simple.

**Consequence:** No Express, Fastify, Zod, ORM, or test framework. Routing, validation, repository code, and tests use project code plus `node:test`.

---

## 3. Database

| Decision | Choice |
| --- | --- |
| Engine | SQLite through built-in `node:sqlite` (`DatabaseSync`). |
| Default file | `./data/triageiq.db`, resolved from the repository root. |
| Migrations | Plain `.sql` files in `src/db/migrations/`, applied in name order inside a transaction, recorded in `schema_migrations`. |
| Data access | Repository modules in `src/db/repositories/`. Handlers do not write raw SQL. |
| Tenant isolation | Every tenant-owned query gets a `company_id` clause from `tenantClause(scope, column)`. |
| Seed | `src/db/seed.js` creates HackerRank, Claude, and Visa once. It is idempotent and creates no users. |

**Why SQLite:** The product runs as a single Node process for one deployment. SQLite gives real persistence, transactions, and foreign keys with no external service.

**PostgreSQL path:** Repository modules hide SQL. A later stage can add a Postgres adapter behind the same functions. The current schema uses SQLite syntax (for example `INTEGER PRIMARY KEY AUTOINCREMENT`, `strftime`), so that move needs a new migration set.

**Known limits:** One writer at a time. The database file is local to the server. A multi-instance deployment needs Postgres and a shared rate-limit store.

---

## 4. HTTP Server

**Decision:** Server-rendered static pages plus a JSON API on `node:http`.

- `src/server/app.js` holds an explicit route table. There is no path scanning.
- `src/server/http.js` sets JSON responses, error shapes, cookies, body size caps (1 MB), and security headers.
- Static files are served from a fixed whitelist only. No directory listing and no path from the URL.
- Pages: `/` (classic triage console), `/login`, `/dashboard` (session required), `/health`, `/ready`.

**Why:** A small route table is easy to audit. It also allows a strict `Content-Security-Policy` with `default-src 'self'`.

**Rejected:** Express and Fastify add dependencies for routing that this API does not need. Framework SPA tooling adds a build step.

---

## 5. Frontend

**Decision:** Plain HTML, CSS, and vanilla JavaScript ES modules. No framework and no build step.

| File | Purpose |
| --- | --- |
| `index.html`, `index.css`, `app.js`, `triage-engine.js` | Preserved classic triage console at `/`. |
| `login.html`, `login.js` | Sign in, register, and Super Admin bootstrap. |
| `dashboard.html`, `dashboard.css`, `dashboard.js` | Authenticated workspace: Overview, Tickets, Companies, Team, Activity. |

- Dynamic content is built with DOM nodes and `textContent`. There is no dynamic `innerHTML`.
- The dashboard and login pages use the system font stack. The external Google Fonts link was removed from `index.html`.
- Theme is light or dark. The default follows the operating system. The choice is stored in `localStorage`.
- Dialogs use native `<dialog>` with labels and focus handling.

**Why:** The classic console must keep working with no build step. Vanilla modules meet this requirement and keep page weight low.

---

## 6. Authentication and Sessions

| Decision | Choice |
| --- | --- |
| Password hashing | `crypto.scryptSync` with `N=16384, r=8, p=1`, 16-byte random salt, 64-byte key. Stored as `scrypt$N$r$p$salt$hash`. |
| Password check | `crypto.timingSafeEqual`. |
| Password policy | 8 to 128 characters, at least one letter and one number. |
| Session token | 32 random bytes from `crypto.randomBytes`, sent as hex in the cookie. |
| Session storage | Only the SHA-256 hash of the token is stored in `sessions.token_hash`. |
| Cookie | `triageiq_session`, `HttpOnly`, `SameSite=Lax`, `Path=/`, `Max-Age` from `SESSION_TTL_HOURS` (default 168 hours). `Secure` is on when `COOKIE_SECURE=true` or `NODE_ENV=production`. |
| Logout | Marks `revoked_at` and clears the cookie. |
| Deactivated user | Sessions are revoked. Existing cookies stop working. |
| Registration | The first account becomes `super_admin` with no company. Later public accounts become `customer` and must pick an active company. |

**Why opaque tokens stored hashed:** The server can revoke a session at any time. A leaked database row does not expose a usable token. No JWT signing key rotation is needed.

**Why cookie auth:** Same-origin pages need no token in JavaScript. `HttpOnly` keeps the token away from script code. All state-changing API calls are same-origin JSON, and the API rejects non-JSON bodies. This gives CSRF protection without a token field.

**Not implemented:** Password reset, email verification, multi-factor sign-in, and session listing per user.

---

## 7. Authorization (RBAC)

**Decision:** A central permission map in `src/domain/constants.js` and a server-side check in every handler.

| Role | Scope | Main permissions |
| --- | --- | --- |
| `super_admin` | All companies | Every permission, plus company create and user company transfer. |
| `company_admin` | One company | Tickets, messages, users manage, analytics, activity, audit, company update. |
| `support_agent` | One company | Tickets, messages, assignment, users read, analytics, activity. |
| `customer` | Own tickets in one company | Create tickets, read own tickets, add messages. No internal notes, no triage data. |

- Handlers call `requirePermission(ctx, req, permission)` before any data access.
- Repositories receive a scope from `buildTenantScope(user)`. A non-super user always gets their own `company_id`; a supplied `companyId` cannot widen it.
- Customers get `customerId` in the scope, so ticket queries add `customer_id = ?`.
- Cross-company IDs return `404` so the API does not confirm that a row exists.

**Why server-enforced:** The frontend hides buttons for convenience only. The API is the security boundary.

---

## 8. Security Controls

- Rate limits: 20 requests per 10 minutes per IP for `login` and `register` (separate buckets). 600 API requests per minute per user or IP. In-memory, per process.
- Audit log: auth events, company changes, user changes, ticket changes, message create, delete. Metadata passes through redaction. IP addresses are stored as a keyed SHA-256 hash (`AUTH_SECRET`).
- Error shape: `{ "error": { "code", "message", "details?" } }`. No stack traces, no SQL, no secrets.
- Headers: `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy`.
- No hardcoded secrets. `AUTH_SECRET` must be at least 32 characters when `NODE_ENV=production`.

---

## 9. Configuration

`src/config.js` reads `process.env`. It loads an optional `.env` file from the repository root with `process.loadEnvFile` when present. Real environment values win. `.env` is gitignored; `.env.example` lists the keys.

Invalid values fail at startup with a clear message (for example a bad `PORT` or a short production `AUTH_SECRET`). `PORT=0` lets the OS pick a free port.

---

## 10. Logging and Observability

- `src/observability/logger.js` writes single-line JSON logs.
- Sensitive keys (`password`, `token`, `secret`, `cookie`, `authorization`, and similar) are replaced with `[redacted]`.
- `LOG_LEVEL` accepts `debug`, `info`, `warn`, `error`, `silent`.
- `GET /health` returns process liveness. `GET /ready` runs `SELECT 1` against the database.

---

## 11. Testing and CI

| Decision | Choice |
| --- | --- |
| Test runner | Built-in `node:test` plus `node:assert/strict`. |
| Runner script | `scripts/run-tests.mjs` finds `tests/**/*.test.mjs` and runs `node --test` on all of them. |
| Test database | A fresh temporary SQLite file per test server (`tests/helpers/test-app.mjs`). Tests never touch the developer database. |
| HTTP tests | Real server on `127.0.0.1` with a random port and a cookie-aware test client. |
| Static checks | `npm run check:syntax` checks every `.js` and `.mjs` file. `npm run check:assets` checks local asset paths in all HTML pages. |
| CI | GitHub Actions runs on Node 22.x and 24.x: syntax, assets, migrate, seed twice, tests. |

**Why real HTTP tests:** They cover routing, cookies, headers, and tenant checks together. Mocking the server would not test these parts.

---

## 12. AI Triage in Stage 3

- `src/ai/triage-classifier.js` is a deterministic server-side classifier. It gives `category`, `requestType`, `prioritySuggestion`, `riskLevel`, `riskScore`, `riskRules`, `companySuggestion`, `invalid`, and `justification`.
- No external AI provider is called in Stage 3. Provider keys stay in `.env.example` as comments for later stages.
- Customer API responses hide the stored triage object. Staff responses include it.

**Why:** Stage 3 needs real classification data for tickets and analytics without adding provider cost or secrets. The classic browser engine in `triage-engine.js` stays unchanged for the public console.

---

## 13. Rejected Options

| Option | Why rejected |
| --- | --- |
| `better-sqlite3` or `pg` | Native or extra dependency. `node:sqlite` covers the single-process deployment. |
| Express / Fastify | Extra dependency for routing this small route table handles. |
| React / Vue / Svelte | Adds a build step and breaks the zero-build constraint of the preserved console. |
| JWT sessions | Hard to revoke before expiry. Opaque server sessions are simple and revocable. |
| External AI providers now | Stage 3 scope. Keys, retries, and cost tracking belong to the AI stage. |
| Storing raw IP addresses | Privacy. A keyed hash is enough for abuse checks. |
| Sending passwords or tokens in logs | Unsafe. Logger redaction blocks this, and tests check audit metadata. |
