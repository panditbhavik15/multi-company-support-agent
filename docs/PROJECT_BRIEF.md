# TriageIQ — Project Brief

**Repository:** `https://github.com/panditbhavik15/multi-company-support-agent`
**License:** MIT (Copyright 2026 `panditbhavik15`)
**Methodology:** SCALE Playbook (Setup → Creation → Automation → Launch → Earning)
**Document Status:** Stage 1 Complete — Baseline Audit & Setup (2026-12-27)

---

## 1. Executive Summary

**TriageIQ** is an existing multi-company customer support triage application serving **HackerRank**, **Claude (Anthropic)**, and **Visa**. In its baseline state (`3f36610`), it is a zero-dependency static HTML/CSS/JavaScript app (`index.html`, `index.css`, `app.js`, `triage-engine.js`) with a deterministic rule-based triage engine, sample tickets, a dark-themed two-panel UI, CSV export, a minimal asset-check script, 6 Node.js smoke tests, and a GitHub Actions workflow.

The goal of applying the SCALE Playbook is to evolve TriageIQ — **directly inside the existing repository and without throwing away its identity or working behavior** — into a reliable, modular, grounded, multi-tenant AI customer support platform that is tested, security-hardened, deployment-ready, and instrumented for measurable SaaS value.

---

## 2. Problem Statement

Support operations teams working across multiple products or brands need consistent, safe, policy-aware ticket handling:

1. **Routing consistency:** Tickets arrive with ambiguous or missing company tags, inconsistent subjects, and mixed urgency.
2. **Hallucination & liability risk:** Unchecked AI replies on sensitive domains (fraud, legal threats, privacy/GDPR, billing disputes, account compromise) create financial, regulatory, and reputational risk.
3. **Lack of grounding:** Agents currently paste documentation snippets manually per ticket; there is no tenant-scoped knowledge base or retrieval pipeline, and no verification that a draft reply actually reflects source documentation.
4. **No operational memory or governance:** Session history lives only in browser memory and vanishes on reload. There is no database, audit trail, escalation workflow, authentication, tenant isolation, or cost/quality measurement.

---

## 3. Product Identity to Preserve

- **Name & Branding:** TriageIQ — multi-company support routing console (`HR`, `CL`, `VI` brand badges, clean indigo/emerald/amber/rose dark design system).
- **Initial Tenants:** HackerRank, Claude (Anthropic), and Visa (extensible to arbitrary onboarded companies).
- **Core Output Contract (backward-compatible):**
  - `status`: `'replied' | 'escalated'`
  - `product_area`: category string (e.g. `Assessment`, `API`, `Card Services`, `Fraud`, etc.)
  - `request_type`: `'product_issue' | 'bug' | 'feature_request' | 'invalid'`
  - `response`: customer-facing reply
  - `justification`: internal-only routing explanation (never leaked to customers)
- **Built-in Demo & Export:** Existing sample tickets for all three companies and CSV export workflow (hardened against formula injection).
- **License & Openness:** MIT-licensed repository; zero hardcoded secrets.

---

## 4. Baseline Repository Audit Summary (Commit `3f36610`)

### Inventory (11 tracked files)

| File | Role | Size / Lines |
| --- | --- | --- |
| `index.html` | Two-panel static UI markup (ticket form + result panel) | 186 lines |
| `index.css` | Dark glassmorphic design system & responsive breakpoints (`900px`, `480px`) | 853 lines |
| `app.js` | Form controller, 3 hardcoded samples, simulated spinner delay, CSV export | 222 lines |
| `triage-engine.js` | Rule-based classifier, escalation check, reply generator (`window.triageTicket`) | 160 lines |
| `triage_results.csv` | Example CSV export of 3 sample tickets (dated `2026-05-01`) | 4 lines |
| `scripts/check-assets.mjs` | Checks local `src`/`href` targets in `index.html` | 20 lines |
| `tests/triage-engine.test.mjs` | 6 `node:test` smoke tests run via `node:vm` | 87 lines |
| `.github/workflows/node.js.yml` | Static CI on Node `20.x` and `22.x` (`*.js` syntax, assets, tests) | 41 lines |
| `README.md` | Project overview, structure, and local test instructions | 80 lines |
| `LICENSE` | MIT License | 21 lines |

No `package.json`, backend server, database, `.env.example`, `.gitignore`, linter/formatter, auth layer, or knowledge base exists yet.

### Verified Baseline Checks (2026-12-27, Node.js `v24.14.1`)

- `node --check app.js` — PASS
- `node --check triage-engine.js` — PASS
- `node scripts/check-assets.mjs` — PASS (`Checked 3 local asset reference(s) in index.html.`)
- `node --test tests/*.test.mjs` — PASS (6/6 tests passed, 0 failed)

### Confirmed Bugs, Technical Debt & Security Findings

All findings below were verified against source lines and reproduced via `node` against `triage-engine.js` (no source files modified in Stage 1):

| ID | Severity | Area | Finding | Evidence |
| --- | --- | --- | --- | --- |
| BUG-01 | High | `triage-engine.js:13,87` | Substring match for `'sue'` matches `'issue'`, `'issues'`, `'reissue'`, `'pursue'`, escalating benign tickets as high-priority. | Verified: `"I have a small issue with my Claude API plan limits."` → `escalated` |
| BUG-02 | High | `triage-engine.js:10,85,87` | Substring match for `'hack'` only strips `'hackerrank'`, so `'hackathon'` / `'lifehack'` still trigger escalation. | Verified: `"Can we run a HackerRank hackathon event..."` → `escalated` |
| BUG-03 | Medium | `triage-engine.js:94,106,147` | Context length boundary mismatch (`< 20` vs `> 20`): a 20-char context returns `status: 'replied'` with the "insufficient context" fallback reply and justification. | Verified with `'12345678901234567890'` |
| BUG-04 | High | `triage-engine.js:94-96,147` | No relevance/grounding check: unrelated 25-char text (`"The weather today is sunny..."`) produces `status: 'replied'` quoted as documentation. | Verified empirically |
| BUG-05 | Medium | `triage-engine.js:95-96` | Naive `split(/[.!?]/)` breaks decimals/domains (`claude.ai`, `v2.5` → `claude. ai`, `v2. 5`), inserts double spaces, and produces trailing `..`. | Verified empirically |
| BUG-06 | Medium | `triage-engine.js:47-55` | Selected company is blindly trusted even when ticket text clearly belongs to another brand; unsupported company strings (`"FakeCorp"`) pass through unvalidated. | Verified empirically |
| BUG-07 | Medium | `triage-engine.js:117,120,147` | `triageTicket(undefined)` and non-string `context` throw `TypeError`; `triageTicket({})` formats `"undefined undefined"` (19 chars), bypassing length `< 8` validation. | Verified empirically |
| BUG-08 | Low | `triage-engine.js:66-74` | Tie-breaking in `detectProductArea` / `detectCompany` depends on object key order (`'plan'` vs `'api'` resolves to `Billing` over `API`). | Verified empirically |
| BUG-09 | Low | `triage-engine.js:13` | Typo in escalation keyword `'complaint to regulato'`. | Source inspection |
| BUG-10 | Low | `triage_results.csv:4` vs engine | Sample CSV labels Visa unauthorized charge as `Fraud`, while current engine classifies it as `Card Services` (`card` + `transaction` = 2 vs `unauthorized` = 1). | Verified empirically |
| BUG-11 | Medium | `app.js:70-108` | Submit button is not disabled during async processing; rapid double-click or reset mid-flight causes race conditions and duplicate history rows. | Source inspection |
| BUG-12 | Low | `app.js:87-92` | Artificial ~2.5–4s delay (`setTimeout`) wraps a synchronous <1ms function with fake progress steps. | Source inspection |
| SEC-01 | High | `triage-engine.js:57-64` | Indirect prompt injection in `context` is never scanned; injected instructions are echoed verbatim as a grounded reply. | Verified empirically |
| SEC-02 | High | `app.js:191-194` | CSV export quotes values (RFC 4180) but does not neutralize formula-injection prefixes (`=`, `+`, `-`, `@`, `\t`, `\r`) (CWE-1236). | Source inspection |
| SEC-03 | High | `app.js:139,153-174` | `innerHTML` interpolates `text`, `result.product_area`, and `result.status` directly — safe only while values are hardcoded, XSS sink once dynamic/LLM/DB data arrives. | Source inspection |
| SEC-04 | Medium | `index.html:8-10` | External Google Fonts load leaks visitor IP/Referer to third parties; no CSP or security headers exist. | Source inspection |
| DEBT-01 | Medium | `triage-engine.js:159` | Global `window.triageTicket` coupling prevents direct ES module import in Node.js (tests rely on `node:vm`). | Source inspection |
| DEBT-02 | Medium | `.github/workflows/node.js.yml:32` | `for file in *.js` only syntax-checks root-level JS files; subdirectories will be skipped silently. | Source inspection |
| DEBT-03 | Low | `app.js:171`, `index.html`, `index.css` | Missing `aria-live` announcements, `prefers-reduced-motion` support, `:focus-visible` styles, and non-emoji priority labels; missing `maxlength` on inputs. | Source inspection |
| DEBT-04 | High | Repo-wide | No backend API, persistent storage, auth/RBAC, tenant isolation, KB/RAG, LLM provider abstraction, structured logs, health check, `.gitignore`, `.env.example`, or JSON export button. | Source inspection |

---

## 5. Target Outcomes (SCALE)

- **S (Setup):** Repository audited, bugs cataloged, architecture/PRD/roadmap/risk/acceptance docs baselined, MVP scope locked.
- **C (Creation):** Modular AI engines, pluggable LLM provider abstraction (zero hardcoded keys), tenant-scoped KB & RAG, response validation, persistent database with tenant isolation, responsive multi-view dashboard, ticket history, JSON + safe CSV export, company policies.
- **A (Automation):** Unit, integration, and E2E tests; linting/formatting; GitHub Actions CI covering all source files; DB migrations; retry/timeout handling; env validation; structured redacted logs.
- **L (Launch):** Auth + RBAC, strict tenant isolation, API validation & rate limiting, security headers/CSP, health/readiness endpoints, error reporting, deployment & rollback runbooks, responsive verification. *(No deployment claimed until actually executed and verified.)*
- **E (Earning / Measurable Value):** Company onboarding flow, ticket resolution & escalation metrics, AI quality/override metrics, token/cost-per-ticket tracking, SaaS pricing plan proposal, and post-MVP roadmap (no premature payment integration).

---

## 6. Stage 1 Completion & Next Gate

Stage 1 completes the full audit and creates the six required Phase S documents in `docs/`. No production source code or tests were modified in Stage 1. Stage 2 locks architecture and technology choices (backend runtime, database driver, LLM providers, auth mechanism) before Stage 3 implementation begins.
