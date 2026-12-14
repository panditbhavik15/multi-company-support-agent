# TriageIQ — Multi-Company Support Agent

A static web application built with HTML, CSS, and Vanilla JavaScript that classifies, routes, and drafts responses for customer support tickets across **HackerRank**, **Claude (Anthropic)**, and **Visa**.

## Overview

Support teams handling inquiries across multiple products need consistent routing and policy-aware escalation. **TriageIQ** runs a deterministic, rule-based triage engine directly in the browser (`triage-engine.js`) paired with an interactive ticket console (`index.html`, `index.css`, `app.js`).

Given a company (or `Unknown / None` for automatic detection), subject, issue description, and optional support documentation excerpts, the engine decides whether a ticket can be **auto-replied** using the provided context or **escalated** for human review.

## Features

- **Multi-Company Detection:** Supports **HackerRank**, **Claude**, and **Visa**, and automatically infers the company from ticket text when none is selected.
- **Input Validation & Prompt-Injection Filtering:** Flags empty/gibberish submissions and prompt-injection patterns (e.g. `ignore previous instructions`, `system prompt`) as `invalid` and escalates them.
- **Classification:** Categorizes tickets by **Product Area** (`Billing`, `Account Access`, `Assessment`, `API`, `Card Services`, `Fraud`, `Technical Issue`, `Feature Request`, `Data & Privacy`, or `General`) and **Request Type** (`product_issue`, `bug`, `feature_request`, or `invalid`).
- **Policy-Based Escalation:** Automatically escalates high-risk topics (such as `Fraud`, `Data & Privacy`, legal threats, billing disputes, or account compromise) as well as tickets missing sufficient support context (`< 20` characters).
- **Grounded Responses & Internal Justification:** Drafts a customer-facing reply from the supplied documentation context alongside an internal-only justification explaining the routing decision and a collapsible raw JSON payload.
- **Built-In Samples & CSV Export:** Cycle through sample tickets for all three companies with **Load Sample** and download session history as a CSV file via **Export CSV** (see [`triage_results.csv`](triage_results.csv) for an example export).

## How It Works

`window.triageTicket({ issue, subject, company, context })` in [`triage-engine.js`](triage-engine.js) runs five steps:

1. **Validate Input** (`isInvalidInput`) — rejects short (`< 8` chars), repetitive, or prompt-injection inputs.
2. **Detect Company** (`detectCompany`) — uses the selected company or matches keyword lists in `COMPANY_KEYWORDS`; escalates if no company matches.
3. **Classify Ticket** (`detectProductArea`, `detectRequestType`) — scores keyword matches to assign a product area and request type.
4. **Evaluate Escalation** (`shouldEscalate`) — checks high-risk areas, `ESCALATION_KEYWORDS`, and whether enough support context was provided.
5. **Generate Output** (`generateResponse`, `generateJustification`) — returns `{ status, product_area, response, justification, request_type }`.

## Project Structure

```text
multi-company-support-agent/
├── .github/workflows/node.js.yml   # CI syntax, asset, and unit test checks
├── index.html                      # Application markup and form/result panels
├── index.css                       # Styling and responsive layout
├── app.js                          # UI controller, sample loader, and CSV export
├── triage-engine.js                # Rule-based ticket triage engine
├── triage_results.csv              # Sample exported triage log
├── scripts/check-assets.mjs        # Verifies local asset references in index.html
├── tests/triage-engine.test.mjs    # Unit tests using Node's built-in test runner
└── LICENSE                         # MIT License
```

## Getting Started

No build step, package installation, or backend server is required.

1. **Clone the repository:**

   ```bash
   git clone https://github.com/panditbhavik15/multi-company-support-agent.git
   cd multi-company-support-agent
   ```

2. **Open the app:**
   - Double-click `index.html` to open it directly in your browser, **or**
   - Serve it locally with any static server (such as the VS Code **Live Server** extension or `python -m http.server 8000` and visiting `http://localhost:8000`).

3. **Try it out:**
   - Click **Load Sample** to populate a HackerRank, Claude, or Visa ticket, or enter your own ticket and support context.
   - Click **Triage Ticket** to view the classification, user-facing response, internal justification, and raw JSON.
   - Click **Export CSV** to download all triaged tickets from the current session.

## Running Checks & Tests

Requires **Node.js 20+** (zero npm dependencies):

```bash
node --check app.js
node --check triage-engine.js
node scripts/check-assets.mjs
node --test tests/*.test.mjs
```

These match the checks configured in [`.github/workflows/node.js.yml`](.github/workflows/node.js.yml).

## License

Licensed under the [MIT License](LICENSE).
