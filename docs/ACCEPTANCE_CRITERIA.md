# TriageIQ — Acceptance Criteria (Stage Gates)

**Rule:** A stage is marked complete only when **all** of its criteria pass and verification output is recorded honestly.

---

## Stage 1 — Repository Audit & Setup *(Phase S)*
- [x] Every existing file in the repository inspected and git history reviewed.
- [x] Baseline CI commands run and recorded (`node --check`, `scripts/check-assets.mjs`, `node --test tests/*.test.mjs`).
- [x] Existing bugs, security vulnerabilities, and technical debt cataloged with file/line evidence and empirical reproduction.
- [x] All six Phase S docs created: `PROJECT_BRIEF.md`, `PRD.md`, `ARCHITECTURE.md`, `ROADMAP.md`, `RISK_REGISTER.md`, `ACCEPTANCE_CRITERIA.md`.
- [x] Existing application files left untouched and baseline tests still pass (6/6).

## Stage 2 — Architecture & MVP Planning *(Phase S)*
- [ ] All open architectural decisions in `ARCHITECTURE.md` confirmed (DB driver, Node matrix, deps policy, LLM providers, font/CSP, git branch).
- [ ] Exact REST API contract, error envelope, and RBAC permission matrix documented.
- [ ] `.gitignore`, `.env.example`, and `package.json` created without breaking existing static assets or CI.
- [ ] Default company policies specified for HackerRank, Claude, and Visa.

## Stage 3 — AI-Powered Ticket Processing *(Phase C)*
- [ ] Modular engines created (`security-filter`, `company-detection-engine`, `classification-engine`, `risk-assessment-engine`, `escalation-engine`) + `triage-pipeline.js`.
- [ ] `BUG-01`–`BUG-10` and `SEC-01` fixed and covered by unit tests (including `"issue"` ≠ `"sue"`, `"hackathon"` ≠ `"hack"`, 20-char boundary, undefined/non-string input, company mismatch, unsupported company, typo).
- [ ] LLM provider abstraction supports env-configured providers (`openai`, `anthropic`, `gemini`) and explicitly labeled `deterministic` fallback with zero hardcoded keys.
- [ ] Provider timeout, retry/backoff, and safe escalation on failure verified with fault-injection tests.
- [ ] Existing `window.triageTicket` contract remains backward-compatible and original 6 smoke tests pass.

## Stage 4 — Knowledge Retrieval & Response Validation *(Phase C)*
- [ ] Sentence-aware chunker preserves URLs, domains, decimals, and versions without mangling (`claude.ai`, `v2.5`, `$487.32`).
- [ ] Retrieval engine ranks relevant chunks scoped strictly to `company_id` and rejects irrelevant text below relevance threshold.
- [ ] Response generation produces cited grounded drafts (`citations[]`); no raw unrelated context echoing.
- [ ] Validation engine blocks ungrounded claims, cross-tenant citations, internal-justification leakage, PII echo, prohibited promises, and echoed prompt injection — escalating safely on any failure.
- [ ] Unit tests cover positive grounding, irrelevant context, indirect injection in KB doc, and cross-tenant citation rejection.

## Stage 5 — Database & Multi-Tenant Architecture *(Phase C)*
- [ ] Versioned SQL migrations create all required tables (`companies`, `company_policies`, `users`, `sessions`, `tickets`, `ticket_messages`, `knowledge_documents`, `knowledge_chunks`, `ai_processing_results`, `escalation_records`, `audit_logs`) cleanly from empty DB and support rollback/re-run checks.
- [ ] Idempotent seed populates HackerRank, Claude, Visa, default policies, and curated KB docs.
- [ ] Repository layer enforces `company_id` on every tenant-scoped query; cross-tenant read/write/cite tests verify zero leakage.
- [ ] Ticket triage writes ticket, message, AI result, escalation (when applicable), and audit log atomically.

## Stage 6 — Dashboard & Ticket Management *(Phase C)*
- [ ] Server exposes CRUD/query endpoints for triage, tickets, messages, escalations, KB documents, policies, audit logs, JSON export, and CSV export.
- [ ] All dynamic `innerHTML` sinks removed (`SEC-03`); CSV formula injection neutralized (`SEC-02`); double-submit race and fake delay fixed (`BUG-11`, `BUG-12`).
- [ ] UI preserves TriageIQ visual identity and works responsively across desktop (`1280px+`), tablet (`768px`), and mobile (`375px`).
- [ ] Users can triage tickets, inspect confidence/risk/citations/provider, browse/filter/search tickets, review/approve/edit/resolve escalations, manage company KB & policies, and export JSON/CSV from session or persisted history.
- [ ] Accessibility baseline met (`aria-live`, keyboard focus, `prefers-reduced-motion`, non-color-only priority labels).

## Stage 7 — Automation & Testing *(Phase A)*
- [ ] Unit, integration, and critical-workflow E2E tests pass cleanly with zero skipped critical checks.
- [ ] ESLint + Prettier checks pass with zero errors.
- [ ] Env variable validation rejects invalid/missing required production config with clear errors.
- [ ] Structured JSON logger outputs correlation `trace_id` and redacts secrets/PII.
- [ ] GitHub Actions CI checks all `.js`/`.mjs` files (including `src/`, `scripts/`, `tests/`), assets, lint, format, migrations, unit, integration, and E2E suites.

## Stage 8 — Security & Deployment Readiness *(Phase L)*
- [ ] Password hashing (`scrypt`), session lifecycle (login/logout/expiry/revocation), and deny-by-default RBAC verified by integration tests.
- [ ] Negative cross-tenant security tests pass for tickets, messages, KB docs, policies, analytics, and exports.
- [ ] Rate limiting, request body limits, strict input validation, CSP, and security headers verified on HTTP responses.
- [ ] `/health` and `/ready` endpoints respond accurately (including DB health).
- [ ] `docs/DEPLOYMENT.md`, `docs/ROLLBACK.md`, and `Dockerfile` (or runtime guide) completed; secret scan confirms zero leaked keys.
- [ ] Honest status: no claim of live production deployment unless executed and verified against a real target.

## Stage 9 — SaaS Analytics & Measurable Value *(Phase E)*
- [ ] Company onboarding flow creates a new tenant with default policy, initial KB doc, and admin user with full isolation.
- [ ] Analytics API & dashboard compute real DB-backed metrics: volume, resolution time, auto-reply rate, escalation rate & reasons, AI validation pass rate, human edit/override rate, token usage, and estimated cost-per-ticket.
- [ ] `docs/PRICING_PLAN.md` and `docs/SAAS_ROADMAP.md` created and grounded in measured cost-per-ticket model.
- [ ] `README.md` updated for final platform architecture, configuration, tests, and operations.
- [ ] No payment integration added; final full test suite + lint + asset + CI checks pass.
