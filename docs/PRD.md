# TriageIQ — Product Requirements Document (PRD)

**Status:** Draft for Stage 2 Approval (2026-12-27)
**Product:** TriageIQ — Multi-Company AI Support Platform
**Reference:** [`PROJECT_BRIEF.md`](./PROJECT_BRIEF.md) · [`ARCHITECTURE.md`](./ARCHITECTURE.md) · [`ACCEPTANCE_CRITERIA.md`](./ACCEPTANCE_CRITERIA.md)

---

## 1. Vision & Scope Strategy

Transform TriageIQ from a single-page browser demo into a reliable, auditable, multi-tenant customer support triage and drafting platform where every automated customer reply is **grounded in tenant-specific documentation, validated against company policy, and escalated whenever confidence is low or risk is high**.

### Target Users & Roles

| Role | Primary Needs |
| --- | --- |
| **Platform Admin** | Onboard companies, manage system health, configure global provider limits, view cross-tenant operational metrics (without exposing secrets). |
| **Company Admin** | Manage company support policy, SLA thresholds, knowledge base documents, team users, and company-level analytics/exports. |
| **Support Agent** | Review escalated and drafted tickets, approve/edit/reject AI replies, reply in ticket threads, resolve escalations, filter/search tickets. |
| **Viewer / Analyst** | Read-only access to tickets, triage justifications, analytics dashboards, and sanitized exports for their assigned company only. |

---

## 2. MVP Scope (Must-Have Before Expanding Further)

To prevent premature over-engineering, the **MVP** is strictly defined as:

1. **Bug-fixed, modular triage pipeline** preserving `window.triageTicket` / legacy JSON fields while adding confidence, risk scoring, escalation reasons, and citations.
2. **Modular AI engines** (Company Detection, Ticket Classification, Knowledge Retrieval, Response Generation, Risk Assessment, Escalation, AI Response Validation) behind a **pluggable LLM provider interface** (supporting real API providers via env vars + an honest, clearly labeled deterministic rule/extractive fallback when no API key is configured — never faking an LLM call).
3. **Company-specific knowledge base & RAG** with lexical BM25/TF-IDF retrieval (and optional embedding hook), strict `company_id` filtering, and citation tracking.
4. **Company-specific support policies** (auto-reply confidence floor, risk threshold, mandatory escalation topics, SLA hours, tone guidelines).
5. **Persistent multi-tenant database** with migrations for Companies, Users, Tickets, Ticket Messages, Knowledge Documents/Chunks, AI Processing Results, Escalation Records, and Audit Logs.
6. **Secure auth, RBAC, and tenant isolation** enforced server-side on every API route and repository query.
7. **Responsive dashboard & ticket console** supporting triage submission, ticket queue/filter/search, ticket detail + message history, human review/escalation resolution, KB management, company policy editor, and JSON + formula-safe CSV export.
8. **Automated quality gates**: unit, integration, and critical-flow E2E tests, linting, formatting, CI across all directories, env validation, health checks, redacted structured logging.

### Explicitly Out of Scope for MVP

- Payment processing / Stripe / billing subscriptions (deferred per instructions until core product is stable).
- Real-time bidirectional email/Zendesk/Slack webhook ingestion (planned post-MVP in SaaS roadmap).
- Fine-tuned custom models or GPU-hosted vector databases (deferred until lexical/hybrid retrieval limits are measured).
- Mobile native apps (responsive web covers mobile/tablet).

---

## 3. Functional Requirements

### FR-1: Ticket Intake & Validation
- Accept `company` (optional / `None` for auto-detection), `subject`, `issue` (required), and optional extra `context`.
- Reject or flag empty, non-string, oversized, gibberish, and prompt-injection inputs across **both** ticket text and supplied/retrieved context.
- Clearly distinguish `insufficient_detail` from `prompt_injection` / `invalid` while keeping backward-compatible `request_type: 'invalid'`.

### FR-2: Company Detection & Cross-Check
- Detect company from ticket content using word-boundary alias matching with ambiguity & confidence scoring.
- Validate explicitly selected companies against registered tenant records (reject unknown tenants).
- Flag mismatches when selected company conflicts strongly with ticket text (e.g., selecting `Claude` for a `Visa` ATM decline).

### FR-3: Classification & Risk Assessment
- Classify `product_area` and `request_type` with word-boundary scoring, weighted keywords, deterministic tie-breaking (highest-severity area wins ties instead of object order), and confidence score `0.0–1.0`.
- Compute `risk_score` (`0–100`), `risk_level` (`low | medium | high | critical`), and `matched_rules[]` covering fraud, unauthorized transactions, legal/regulatory threats, data/privacy/GDPR, account compromise, billing disputes, academic/test misconduct, and prompt injection.
- Never false-positive on substrings (`issue` ≠ `sue`, `hackathon` ≠ `hack`, `opinion` ≠ `pin`).

### FR-4: Company-Specific Knowledge Base & RAG
- CRUD for company-scoped knowledge documents (title, category, content, tags, version, active status).
- Chunk documents deterministically with sentence-aware boundaries (preserving decimals, URLs, domains, abbreviations).
- Retrieve top-K relevant chunks strictly scoped to the detected/authorized `company_id`.
- Return similarity/relevance scores and chunk IDs for every citation.

### FR-5: Response Generation & LLM Provider Abstraction
- Single provider interface (`generateReply`, `classifyTicket` optional enhancement, health check, token/cost estimation).
- Providers selectable via environment variables (`AI_PROVIDER`, e.g., `openai`, `anthropic`, `gemini`, or `deterministic` fallback).
- Timeout, bounded retry with exponential backoff + jitter, and graceful degradation (on provider failure, escalate rather than fabricating or crashing).
- Clearly record `provider`, `model`, `fallback_used`, latency, tokens, and estimated USD cost in `ai_processing_results`.

### FR-6: AI Response Validation & Escalation Guardrails
- Validate every candidate draft before marking `status: 'replied'`:
  - Grounding check: response must be supported by retrieved/provided chunks above policy threshold.
  - Citation check: cited chunk IDs must exist and belong to the same `company_id`.
  - Policy & safety check: no internal justification leakage, no PII echo/leakage across tenants, no prohibited promises (e.g., unauthorized refunds).
  - Prompt-injection check: reject drafts echoing injected directives.
- **Fail-safe default:** If validation fails, retrieval is empty/irrelevant, or confidence < company policy threshold, **escalate** to a human agent rather than fabricate.

### FR-7: Human-in-the-Loop Escalation & Ticket Management
- Create `escalation_records` automatically for escalated tickets with reason codes, SLA due timestamp, and priority.
- Agents can list/filter/search tickets (by status, company, risk level, product area, assignee, query).
- Ticket detail view displays conversation thread (`ticket_messages`), internal justification (marked internal-only), AI metadata/citations, risk breakdown, and audit trail.
- Agents can approve/send draft, edit draft before sending, override status, assign, add internal notes, and resolve escalations — every action writes an `audit_logs` entry.

### FR-8: Exports & Analytics (Phase C + E)
- **JSON Export:** Export filtered tickets or full authorized history with schema version, metadata, and redacted PII option.
- **CSV Export:** RFC 4180 compliant, UTF-8 BOM + CRLF option, formula-injection neutralized (`CWE-1236`), accessible from both dashboard and result view.
- **Onboarding & Metrics:** Company onboarding form/API, ticket volume, resolution time, auto-reply rate, escalation rate & top reasons, AI validation pass rate, human edit/override rate, token usage, and estimated cost-per-ticket.

---

## 4. Non-Functional Requirements

| Category | Requirement |
| --- | --- |
| **Security** | Zero hardcoded secrets; `scrypt` password hashing; secure sessions; RBAC + server-side tenant isolation on every query; strict input validation; CSP/security headers; rate limiting; XSS-safe DOM rendering; CSV injection protection. |
| **Privacy** | Redact API keys, auth tokens, card numbers (PAN-like patterns), emails/tokens where configured in structured logs; do not leak internal justification to customer-facing response fields. |
| **Reliability** | Deterministic startup validation of env vars; graceful handling of LLM timeouts/429/5xx; DB transactions for multi-table writes; `/health` and `/ready` endpoints. |
| **Performance** | Local deterministic triage < 50 ms; paginated list APIs; bounded request body and KB document sizes. |
| **Accessibility & UX** | Responsive down to `375px` mobile; keyboard navigable with `:focus-visible`; `aria-live` status updates; respects `prefers-reduced-motion`; non-color-only priority badges. |
| **Maintainability** | Modular ESM codebase; ESLint + Prettier; unit, integration, and E2E tests in GitHub Actions CI covering all source directories; documented migrations and rollback runbook. |
| **Honesty** | Never represent deterministic fallback output as an LLM response; never claim deployment occurred until executed and verified. |

---

## 5. Success Metrics

1. **Safety:** 100% pass rate on escalation policy tests (fraud, legal, privacy, injection in ticket & context) and 0 cross-tenant data leaks in automated isolation tests.
2. **Precision:** 0% false-positive escalation on known benign word-collision fixtures (`"issue"`, `"hackathon"`, `"opinion"`, `"restart"`).
3. **Grounding:** 100% of `replied` tickets cite ≥ 1 valid tenant-owned knowledge chunk (or supplied context passing relevance threshold); unrelated context triggers escalation.
4. **Quality & Efficiency (Phase E):** Trackable auto-reply rate, escalation rate, human edit/override rate, median resolution time, and USD cost-per-ticket per company.
