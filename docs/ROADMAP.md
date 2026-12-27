# TriageIQ — SCALE Roadmap

**Status:** Stage 1 Complete (2026-12-27); Stage 3 core support system implemented (2026-12-27, see note below)
**Execution Rule:** Each stage runs its tests, summarizes changes/files/failures honestly, and passes acceptance criteria before advancing.

---

## Phase Overview

```mermaid
flowchart LR
    S["Phase S: Setup (Stages 1-2)"] --> C["Phase C: Creation (Stages 3-6)"]
    C --> A["Phase A: Automation (Stage 7)"]
    A --> L["Phase L: Launch (Stage 8)"]
    L --> E["Phase E: Earning (Stage 9)"]
```

---

## Stage-by-Stage Plan

### Phase S — Setup

- **Stage 1: Repository Audit & Setup** *(Completed — 2026-12-27)*
  - Inspect all 11 repository files, git history, baseline CI, and tests.
  - Reproduce existing bugs and security issues empirically.
  - Create `docs/PROJECT_BRIEF.md`, `docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/ROADMAP.md`, `docs/RISK_REGISTER.md`, `docs/ACCEPTANCE_CRITERIA.md`.
  - Keep existing code untouched; confirm baseline tests pass (6/6).

- **Stage 2: Architecture & MVP Planning** *(Next)*
  - Finalize open decisions in `ARCHITECTURE.md` (SQLite/Node runtime vs Postgres, zero-dep vs framework, LLM providers, branch strategy, font/CSP choice).
  - Define exact API endpoint contract, error codes, RBAC matrix, and default company policies for HackerRank, Claude, and Visa.
  - Add `.gitignore`, `.env.example`, and `package.json` scripts (keeping existing static app and CI working).
  - Lock MVP boundaries prior to Stage 3 implementation.

### Phase C — Creation

> **Stage 3 scope note (2026-12-27):** The planned Stage 3 work was replaced for this cycle by **Stage 3: Core Support System** (persistence, auth, RBAC, multi-company workspaces, ticket lifecycle, dashboard, secure APIs, tests, docs). It is implemented on branch `feat/stage-3-core-support-system`. See `docs/ARCHITECTURE.md` section 8, `docs/API_SPECIFICATION.md`, and `docs/DATABASE_SCHEMA.md`. The AI provider work listed under Stage 3 below is not done yet and moves to a later stage.

- **Stage 3: AI-Powered Ticket Processing**
  - Fix all verified engine bugs (`BUG-01`–`BUG-10`, `SEC-01`): word-boundary matching, `'sue'`/`'hack'` false positives, 20-char boundary gap, null/type guards, company cross-check & registry validation, severity-aware tie-breaking, typo fix.
  - Implement modular engines under `src/ai/`: `security-filter`, `company-detection-engine`, `classification-engine`, `risk-assessment-engine`, `escalation-engine`.
  - Implement pluggable LLM provider abstraction (`src/ai/providers/`: `base`, `openai`, `anthropic`, `gemini`, `deterministic`) with env-only keys, timeout, retry/backoff, and cost tracking.
  - Wire `src/pipeline/triage-pipeline.js` and keep `triage-engine.js` backward-compatible.

- **Stage 4: Knowledge Retrieval & Response Validation**
  - Implement `src/ai/knowledge-retrieval-engine.js` (sentence-aware chunker preserving decimals/domains, tenant-scoped BM25/TF-IDF retrieval, optional embedding hook).
  - Implement `src/ai/response-generation-engine.js` (grounded citations, policy-aware prompt builder for LLM providers, clean extractive composer for deterministic fallback).
  - Implement `src/ai/validation-engine.js` (grounding overlap check, citation ownership check, PII & internal-justification leak checks, prompt-injection echo check, prohibited-promise check).
  - Enforce fail-safe escalation whenever evidence is missing, irrelevant, or fails validation.

- **Stage 5: Database & Multi-Tenant Architecture**
  - Implement `src/db/` client, versioned SQL migrations (`001_initial_schema.sql`, etc.), rollback helper, and idempotent seed script (HackerRank, Claude, Visa + policies + curated KB articles).
  - Implement tenant-scoped repositories for `companies`, `company_policies`, `users`, `sessions`, `tickets`, `ticket_messages`, `knowledge_documents`, `knowledge_chunks`, `ai_processing_results`, `escalation_records`, `audit_logs`.
  - Enforce mandatory `company_id` filtering on every tenant query and atomic transactions for ticket+AI result+escalation+audit writes.

- **Stage 6: Dashboard & Ticket Management**
  - Build Node HTTP API server (`src/server/`) exposing triage, tickets, messages, escalations, KB documents, policies, exports (JSON + safe CSV), and audit logs.
  - Fix UI bugs (`BUG-11`, `BUG-12`, `SEC-02`, `SEC-03`, `DEBT-03`): eliminate unsafe `innerHTML`, neutralize CSV formula injection, disable submit during in-flight request, remove fake spinner delay, add accessibility (`aria-live`, `:focus-visible`, `prefers-reduced-motion`).
  - Extend the TriageIQ UI into a responsive multi-view console (preserving existing Triage form & visual identity):
    - **Triage Console** (classic + enhanced confidence/risk/citations/provider badges + JSON & CSV export)
    - **Ticket Queue & Detail** (filters, search, thread history, human approve/edit/reject, escalation resolution, internal notes)
    - **Knowledge Base** (CRUD per company + test retrieval preview)
    - **Policies** (company SLA, thresholds, mandatory escalation rules)
    - **Analytics & Onboarding** (wired fully in Stage 9)

### Phase A — Automation

- **Stage 7: Automation & Testing**
  - Complete unit tests (`tests/unit/`), DB/API/RBAC/isolation/retry integration tests (`tests/integration/`), and critical-workflow E2E tests (`tests/e2e/`).
  - Configure ESLint, Prettier, env validation (`src/config/env.js`), structured redacted JSON logger (`src/observability/logger.js`).
  - Update `.github/workflows/node.js.yml` to run syntax checks across **all** `.js`/`.mjs` files, lint, format check, asset check, migration verification, unit, integration, and E2E tests, plus build/startup smoke test.

### Phase L — Launch

- **Stage 8: Security & Deployment Readiness**
  - Full auth + RBAC + session lifecycle (login, logout, rotation, expiry, `scrypt` password hashing).
  - Cross-tenant penetration tests (verify Tenant A cannot read/modify/cite/export Tenant B data).
  - API rate limiting, strict schema validation, body size caps, CSP & HTTP security headers, privacy-aware logging checks (verify zero secrets or PAN/emails leaked in logs).
  - `/health` and `/ready` endpoints, error reporting hooks, `Dockerfile` (optional local build check), `docs/DEPLOYMENT.md`, `docs/ROLLBACK.md`.
  - Responsive UI verification across desktop, tablet, and mobile viewports.

### Phase E — Earning / Measurable Value

- **Stage 9: SaaS Analytics & Measurable Value**
  - Company onboarding workflow (create company, policy defaults, initial KB doc, admin invite/setup).
  - Metrics service & dashboard: ticket volume, resolution time, auto-reply vs escalation rate, escalation breakdown, AI validation pass rate, human edit/override rate (quality proxy), token consumption & estimated cost-per-ticket per company.
  - Create `docs/PRICING_PLAN.md` (Free / Starter / Growth / Enterprise tiers tied to measured unit economics) and `docs/SAAS_ROADMAP.md` (SSO, email/Zendesk webhooks, billing readiness).
  - Update `README.md` to reflect final architecture, setup, env vars, testing, and operations.
  - **No payment integration** added until core platform stability is confirmed.
