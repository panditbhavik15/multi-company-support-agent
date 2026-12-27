# TriageIQ — Architecture

**Status:** Stage 3 core support system implemented (2026-12-27). See section 8 for the code that exists now. Sections 1 to 7 remain the baseline and target design for later stages.
**Repository:** `multi-company-support-agent`

---

## 1. Current Baseline Architecture (`3f36610`)

```mermaid
flowchart LR
    U["Browser User"] --> HTML["index.html + index.css"]
    HTML --> APP["app.js (in-memory state)"]
    APP --> ENG["triage-engine.js (window.triageTicket)"]
    APP --> CSV["CSV Blob Download (client-side)"]
    CI["GitHub Actions (Node 20/22)"] --> CHK["node --check *.js + check-assets.mjs + 6 vm tests"]
```

- Zero runtime dependencies, zero backend, zero database.
- `triage-engine.js` executes synchronously in the browser (and in `node:vm` for tests).
- All history is lost on refresh; no API key protection is possible client-side.

---

## 2. Target Architecture (Phases C → A → L → E)

```mermaid
flowchart TB
    UI["Responsive Web Console (public/ - preserved TriageIQ UI + Dashboard views)"]
    API["Node.js HTTP API Server (src/server/)"]
    SEC["Security Layer: Auth, RBAC, Tenant Guard, Rate Limiter, Headers, Validation"]
    PIPE["Triage Pipeline Orchestrator (src/pipeline/triage-pipeline.js)"]

    subgraph AI["Modular AI Engines (src/ai/)"]
        CD["Company Detection Engine"]
        CL["Ticket Classification Engine"]
        RA["Risk Assessment Engine"]
        KR["Knowledge Retrieval Engine (BM25 / TF-IDF + Optional Embeddings)"]
        RG["Response Generation Engine"]
        VAL["AI Response Validation Engine"]
        ESC["Escalation Engine"]
    end

    PROV["LLM Provider Abstraction (OpenAI | Anthropic | Gemini | Deterministic Fallback)"]
    DB["Persistence Layer (Repository Pattern -> SQLite w/ migrations; PostgreSQL-ready)"]
    OBS["Observability: Structured Redacted Logs, Metrics, /health, /ready"]

    UI -->|"HTTPS JSON API"| API
    API --> SEC --> PIPE
    PIPE --> CD --> CL --> RA --> KR --> RG --> VAL --> ESC
    RG --> PROV
    PIPE --> DB
    KR --> DB
    API --> DB
    API --> OBS
```

### Design Principles

1. **Preserve & Reuse:** Existing UI design tokens (`index.css`), TriageIQ branding, sample tickets, and `triageTicket` output contract remain intact. A thin compatibility wrapper continues to serve the classic triage console at `/` alongside the full authenticated dashboard.
2. **Server-Side Secrets & Isolation:** All LLM API keys, session secrets, auth verification, and `company_id` scoping live exclusively on the server.
3. **Minimal Dependencies:** Prefer Node.js built-ins (`node:http`, `node:crypto`, `node:test`, `node:sqlite` or minimal verified driver — decision locked in Stage 2). Avoid heavy SPA frameworks unless strictly needed; modular ES modules + semantic HTML/CSS deliver fast, responsive, zero-build-fragility UI.
4. **Honest Fallback:** When no external LLM key is configured (e.g., local dev/CI), the pipeline runs the `deterministic` extractive/grounded provider and **explicitly reports `provider: "deterministic"` and `fallback_used: false|true`** — never pretending to be an LLM.
5. **Fail-Safe Escalation:** Any validation failure, low confidence, missing/irrelevant KB chunk, prompt injection, high-risk topic, or external AI outage transitions the ticket to `escalated` with clear `reason_codes`.

---

## 3. Proposed Directory Layout (Incremental Evolution)

```text
multi-company-support-agent/
├── docs/                          # Phase S + L/E documentation
│   ├── PROJECT_BRIEF.md
│   ├── PRD.md
│   ├── ARCHITECTURE.md
│   ├── ROADMAP.md
│   ├── RISK_REGISTER.md
│   ├── ACCEPTANCE_CRITERIA.md
│   ├── DEPLOYMENT.md              # Added in Stage 8
│   ├── ROLLBACK.md                # Added in Stage 8
│   ├── PRICING_PLAN.md            # Added in Stage 9
│   └── SAAS_ROADMAP.md            # Added in Stage 9
├── src/
│   ├── config/                    # Env schema validation & defaults
│   ├── ai/
│   │   ├── company-detection-engine.js
│   │   ├── classification-engine.js
│   │   ├── risk-assessment-engine.js
│   │   ├── knowledge-retrieval-engine.js
│   │   ├── response-generation-engine.js
│   │   ├── escalation-engine.js
│   │   ├── validation-engine.js
│   │   ├── security-filter.js     # Prompt-injection & input hygiene (ticket + context)
│   │   └── providers/             # base.js, openai.js, anthropic.js, gemini.js, deterministic.js
│   ├── pipeline/
│   │   └── triage-pipeline.js     # Composes all 7 engines + telemetry
│   ├── db/
│   │   ├── client.js              # DB adapter (SQLite default; repo pattern for Postgres)
│   │   ├── migrations/            # Versioned forward/rollback SQL migrations
│   │   ├── seed.js                # Demo companies (HackerRank, Claude, Visa), policies, KB docs
│   │   └── repositories/          # Tenant-scoped repos (every query requires company_id)
│   ├── security/                  # Auth (scrypt + signed/DB sessions), RBAC, rate-limit, CSP
│   ├── services/                  # Ticket, KB, Escalation, Policy, Export, Onboarding, Analytics
│   ├── observability/             # Redacted JSON logger, metrics aggregator, error handler
│   └── server/                    # HTTP router, middleware, REST API handlers, static file server
├── index.html, index.css, app.js  # Preserved/upgraded TriageIQ frontend (or served by server)
├── triage-engine.js               # Thin browser/legacy compatibility facade around pure logic
├── scripts/                       # check-assets.mjs, lint/syntax across src/ & tests/, migrate
├── tests/
│   ├── unit/                      # Per-engine & security/CSV/validation tests
│   ├── integration/               # DB migrations, tenant isolation, API, RBAC, provider retries
│   └── e2e/                       # Critical workflow tests (live HTTP server + browser/UI checks)
└── .github/workflows/             # CI: lint, format check, syntax, assets, migrate, unit/int/e2e
```

---

## 4. Pipeline Data Flow & Contract

### 8-Stage Execution Flow (`triagePipeline.run`)

1. **Sanitize & Input Security (`security-filter.js`):** Enforce types/max lengths; detect direct prompt injection (ticket) and indirect prompt injection (context/KB chunks); distinguish `invalid` vs `insufficient_detail`.
2. **Company Detection (`company-detection-engine.js`):** Validate explicit company against tenant registry; detect via word-boundary aliases; score confidence & ambiguity; flag mismatches.
3. **Classification (`classification-engine.js`):** Weighted word-boundary scoring for `product_area` and `request_type`; severity-aware tie-breaking; confidence `0–1`.
4. **Risk Assessment (`risk-assessment-engine.js`):** Rule + keyword (word-boundary) scoring `0–100`; levels `low | medium | high | critical`; outputs `matched_rules[]`.
5. **Knowledge Retrieval (`knowledge-retrieval-engine.js`):** Sentence-safe chunking; tenant-filtered BM25/TF-IDF ranking (plus optional embedding vector scorer hook); filters out chunks below `min_relevance`. Also scores any ad-hoc `context` supplied with the ticket.
6. **Response Generation (`response-generation-engine.js`):** Calls configured LLM provider (with retry/backoff/timeout) OR deterministic grounded extractive composer; instructs model to answer strictly from cited chunks; returns draft + `cited_chunk_ids` + usage telemetry.
7. **AI Response Validation (`validation-engine.js`):** Checks grounding token overlap/support against cited chunks, verifies chunk ownership matches `company_id`, scans for internal-justification/PII leakage, unsafe commitments, and echoed prompt injection.
8. **Escalation Decision (`escalation-engine.js`):** Applies company policy (`min_confidence`, `min_retrieval_score`, `max_auto_reply_risk`, `mandatory_escalation_areas`, SLA hours) + validation outcome + provider errors. Produces final `status` (`replied` or `escalated`), `escalation_reasons[]`, customer-safe `response`, and internal-only `justification`.

### Structured Result Schema (v2, backward-compatible)

```json
{
  "schema_version": "2.0",
  "trace_id": "uuid",
  "status": "replied | escalated",
  "company": "HackerRank",
  "company_confidence": 0.94,
  "company_mismatch": false,
  "product_area": "Assessment",
  "request_type": "product_issue",
  "confidence": 0.86,
  "risk_score": 15,
  "risk_level": "low",
  "escalation_reasons": [],
  "response": "Customer-facing grounded reply…",
  "justification": "Internal-only decision trace…",
  "citations": [{ "document_id": "doc_1", "chunk_id": "chk_2", "title": "Test Expiry Policy", "score": 0.78 }],
  "validation": { "passed": true, "checks": { "grounding": true, "citations": true, "injection": true, "pii": true, "policy": true }, "issues": [] },
  "policy": { "policy_version": 1, "sla_hours": 24, "priority": "normal" },
  "provider": { "name": "deterministic", "model": "grounded-extractive-v1", "fallback_used": false, "latency_ms": 4, "input_tokens": 0, "output_tokens": 0, "estimated_cost_usd": 0 }
}
```

---

## 5. Relational Data Model (Target — Stage 5)

```mermaid
erDiagram
    companies ||--o{ company_policies : configures
    companies ||--o{ users : employs
    companies ||--o{ tickets : owns
    companies ||--o{ knowledge_documents : owns
    companies ||--o{ audit_logs : records
    tickets ||--o{ ticket_messages : contains
    tickets ||--o{ ai_processing_results : produces
    tickets ||--o{ escalation_records : triggers
    knowledge_documents ||--o{ knowledge_chunks : splits_into
```

| Table | Key Columns | Tenant Isolation |
| --- | --- | --- |
| `companies` | `id`, `slug` (unique), `name`, `status`, `plan`, `created_at` | Root tenant entity |
| `company_policies` | `id`, `company_id` (FK), `version`, `min_confidence`, `min_retrieval_score`, `max_auto_reply_risk`, `mandatory_escalation_areas` (JSON), `sla_hours_by_risk` (JSON), `tone_guideline`, `is_active` | Unique active per `company_id` |
| `users` | `id`, `company_id` (nullable only for `platform_admin`), `email` (unique), `name`, `password_hash`, `role`, `is_active`, `created_at` | Scoped to `company_id` |
| `sessions` | `id`, `user_id` (FK), `token_hash` (unique), `expires_at`, `created_at`, `revoked_at` | Bound to user's `company_id` & `role` |
| `tickets` | `id`, `company_id` (FK), `ticket_number`, `subject`, `status` (`open\|auto_replied\|escalated\|in_review\|resolved\|closed`), `priority`, `product_area`, `request_type`, `risk_level`, `confidence`, `assigned_to`, `created_at`, `updated_at`, `resolved_at` | Indexed & queried strictly with `company_id` |
| `ticket_messages` | `id`, `ticket_id` (FK), `company_id` (FK), `sender_type` (`customer\|ai\|agent\|system`), `sender_id`, `body`, `is_internal`, `created_at` | Composite FK / scoped by `company_id` |
| `knowledge_documents` | `id`, `company_id` (FK), `title`, `category`, `source_ref`, `version`, `content`, `tags` (JSON), `status` (`active\|archived`), `created_by`, `created_at`, `updated_at` | Scoped by `company_id` |
| `knowledge_chunks` | `id`, `document_id` (FK), `company_id` (FK), `chunk_index`, `content`, `token_count`, `term_freq` (JSON), `embedding` (nullable JSON/BLOB) | Scoped by `company_id` |
| `ai_processing_results` | `id`, `ticket_id` (FK), `company_id` (FK), `trace_id`, `provider`, `model`, `fallback_used`, `classification_json`, `risk_json`, `citations_json`, `validation_json`, `confidence`, `outcome` (`replied\|escalated`), `latency_ms`, `input_tokens`, `output_tokens`, `estimated_cost_usd`, `human_edited`, `created_at` | Scoped by `company_id` |
| `escalation_records` | `id`, `ticket_id` (FK), `company_id` (FK), `reason_codes` (JSON), `risk_level`, `status` (`open\|assigned\|resolved\|dismissed`), `assigned_to`, `sla_due_at`, `resolution_note`, `created_at`, `resolved_at` | Scoped by `company_id` |
| `audit_logs` | `id`, `company_id` (nullable for platform events), `actor_id`, `actor_role`, `action`, `resource_type`, `resource_id`, `metadata_redacted` (JSON), `ip_hash`, `created_at` | Append-only; scoped by `company_id` |

---

## 6. Security & Deployment Boundaries

- **Auth & Sessions:** Passwords hashed with `crypto.scrypt` + per-user random salt + `timingSafeEqual`. Opaque random session tokens stored hashed (`SHA-256`) in `sessions` table; cookies set `HttpOnly; SameSite=Lax; Path=/` (plus `Secure` in production).
- **RBAC:** Enforced via central permission matrix middleware (`tickets:read`, `tickets:write`, `tickets:resolve`, `kb:write`, `policy:write`, `exports:read`, `analytics:read`, `users:manage`, `companies:manage`).
- **API Hardening:** Body size cap (e.g., 1 MB JSON), schema validation on every endpoint, per-IP and per-user sliding-window rate limits, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, strict `Content-Security-Policy`, CORS disabled by default (same-origin) or allowlisted via `CORS_ORIGINS`.
- **LLM Provider Security:** API keys read solely from `process.env`; redacted from all logs/errors; outbound timeouts + retry limits + safe fallback to escalation.

---

## 7. Open Architectural Decisions (Confirm in Stage 2)

1. **Database Engine:** Default to SQLite via Node.js built-in `node:sqlite` (zero native dependencies, file-backed persistence, works on Node `22.5+`/`24.x`) behind a repository interface ready for PostgreSQL later — *or* add `pg` / `better-sqlite3`?
2. **External Dependencies:** Keep runtime dependencies at zero (Node built-ins + `fetch`) vs adding Express/Fastify/Zod? Recommendation: keep zero or minimal deps (Node built-ins + ESLint/Prettier as devDependencies only, unless PostgreSQL is required now).
3. **LLM Providers:** Support OpenAI (`OPENAI_API_KEY`), Anthropic (`ANTHROPIC_API_KEY`), and Google Gemini (`GEMINI_API_KEY`) via native `fetch` REST calls + `deterministic` grounded fallback when unconfigured.
4. **Hosting Target (for Stage 8 docs):** Document Docker + Node.js runtime (compatible with Render/Fly.io/Railway/Cloud Run) without claiming live deployment unless executed.
5. **Font Loading:** Replace external Google Fonts CDN links in `index.html` with privacy-friendly system font stack (or optional self-hosted/opt-in) so the CSP stays `default-src 'self'` with zero third-party IP leakage.

---

## 8. Stage 3 Implementation Status (Core Support System)

**Status:** Implemented and tested on branch `feat/stage-3-core-support-system` (2026-12-27).
This stage delivers the multi-tenant support core. Sections 2 and 5 above describe the wider target; the items below are the code that exists now.

### 8.1 What Is Built

```mermaid
flowchart LR
    B["Browser"] --> P["Static pages: / (classic), /login, /dashboard"]
    B -->|"JSON + session cookie"| S["node:http server (src/server/app.js)"]
    S --> A["Auth + RBAC + rate limit"]
    S --> H["Handlers: auth, companies, tickets, users, analytics, pages"]
    H --> R["Repositories (tenant-scoped)"]
    H --> C["Deterministic classifier (src/ai/triage-classifier.js)"]
    R --> DB["SQLite via node:sqlite (data/triageiq.db)"]
    S --> L["JSON logger with redaction"]
```

| Area | Implementation |
| --- | --- |
| Server | `src/server/app.js` route table, `http.js` JSON/cookies/headers, `index.js` startup and graceful shutdown |
| Auth | `handlers/auth.js`, `server/auth.js`, `security/passwords.js`, `db/repositories/sessions.js` |
| RBAC | `security/rbac.js`, `domain/constants.js`, `requirePermission` in every handler |
| Tenant isolation | `buildTenantScope` plus `tenantClause` in `db/sql.js`, applied in every repository query |
| Companies | `handlers/companies.js`, `db/repositories/companies.js` |
| Tickets | `handlers/tickets.js`, `db/repositories/tickets.js`, `messages.js`, `activity.js` |
| Team | `handlers/users.js`, `db/repositories/users.js` |
| Analytics and audit | `handlers/analytics.js`, `db/repositories/analytics.js`, `audit.js` |
| Database | `migrations/001_initial_schema.sql` (roles, companies, users, sessions, support_tickets, ticket_messages, ticket_activity, audit_logs), `migrate.js`, `seed.js` |
| Frontend | Preserved classic console at `/`; `login.html` and `login.js`; `dashboard.html`, `dashboard.css`, `dashboard.js` |
| Tests | 8 files, 35 tests, real HTTP servers with temporary SQLite databases |

### 8.2 Data Flow

1. Browser sends a request with the `triageiq_session` cookie.
2. `loadRequestAuth` hashes the token (SHA-256) and looks up an active, unexpired, unrevoked session.
3. The rate limiter checks the user or IP.
4. The handler calls `requirePermission`. A failure returns `401` or `403`.
5. The handler builds a tenant scope. Non-super users are bound to their own company; customers are bound to their own tickets.
6. The repository runs SQL with the tenant clause. A missing row returns `404`.
7. Mutations run in a transaction. Ticket changes write activity rows. Security-relevant changes write audit rows with redacted metadata and a hashed IP.
8. The response uses the `{ data }` or `{ error }` envelope with security headers.

### 8.3 Stage 3 Decisions

All technical choices are recorded in [`TECH_STACK_DECISIONS.md`](TECH_STACK_DECISIONS.md). The main points:

- Node.js 22.13+ (Node 24 recommended), zero dependencies, ES modules.
- SQLite via `node:sqlite`; forward-only SQL migrations; idempotent seed.
- Opaque session tokens stored hashed; scrypt password hashes; `HttpOnly` cookie.
- Deterministic server classifier. No external AI provider is called.
- Vanilla HTML, CSS, and JavaScript. No dynamic `innerHTML`.

### 8.4 Differences from the Wider Target

- Tables not yet created: `company_policies`, `knowledge_documents`, `knowledge_chunks`, `ai_processing_results`, `escalation_records`.
- No LLM provider abstraction, retrieval, or response validation yet. Those belong to the AI and knowledge stages.
- Status values follow the Stage 3 request (`open`, `in_progress`, `pending`, `resolved`, `closed`) instead of the earlier `auto_replied` or `escalated` set in section 5.
- `platform_admin` in section 5 is named `super_admin` in code and in the `roles` table.
- The classic console still uses the browser engine. The server classifier runs only when a ticket is created through the API or dashboard.

### 8.5 Related Documents

- [`DATABASE_SCHEMA.md`](DATABASE_SCHEMA.md)
- [`API_SPECIFICATION.md`](API_SPECIFICATION.md)
- [`DEVELOPMENT_SETUP.md`](DEVELOPMENT_SETUP.md)
- [`TECH_STACK_DECISIONS.md`](TECH_STACK_DECISIONS.md)
